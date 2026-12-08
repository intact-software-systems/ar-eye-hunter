import type { ALMessage } from '../../../al-contracts/al-contract.ts';
import type { ALAdmissionReadSession } from '../../al-admission-work-backend.ts';
import type { ALOutboundAdmissionReads } from '../admission/al-outbound-admission-reads.ts';
import { readALOutboundSendGuards } from '../admission/read-al-outbound-send-guards.ts';
import { isALOutboundReceiptComplete } from '../transition-al-outbound-pending-ack.ts';

export interface ReadALOutboundResumedFallbacksInput<TPrepared> {
    readonly reads: ALOutboundAdmissionReads<TPrepared>;
    readonly session: ALAdmissionReadSession;
    /** The msgIds whose own sending still has work to run (`readALOutboundWorkingMessages`). */
    readonly working: ReadonlySet<string>;
}

/**
 * The sends of this pair that hand over to WS after admission (P4) and whose work still runs: each live sent row that
 * records `fallbackCarrier: 'ws'`, is neither ended nor superseded, and either still has a send to run or waits for its
 * receipt. A send that went out and asks for no receipt has nothing left to hand over. Each is the canonical envelope
 * its admission stored, with the frozen audience, the deadline and the msgId it was sent with. A row its validation
 * refuses rejects the read, as it does every other read of that row.
 */
export async function readALOutboundResumedFallbacks<TPrepared>(
    input: ReadALOutboundResumedFallbacksInput<TPrepared>
): Promise<readonly ALMessage[]> {
    const { reads, session, working } = input;
    const stored = await reads.listStoredMessages(session);
    const handedOver = stored.filter((row) => !row.ended && row.policy.fallbackCarrier === 'ws');
    const resumed = await Promise.all(handedOver.map(async ({ msgId }) => {
        const sent = await reads.readSentMessage(session, msgId);
        if (sent === undefined) {
            return [];
        }
        const guards = await readALOutboundSendGuards(reads, session, sent.msg);
        const receiptOpen = guards.kind === 'current' && guards.receiptState !== undefined &&
            !isALOutboundReceiptComplete(guards.receiptState);
        return guards.kind === 'current' && (receiptOpen || working.has(msgId)) ? [sent.msg] : [];
    }));
    return resumed.flat();
}
