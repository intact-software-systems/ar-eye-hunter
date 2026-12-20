import type { ALMessage } from '../../../al-contracts/al-contract.ts';
import { readALAdmissionVerdict, type ALAdmissionCorruptionError } from '../../al-admission-decoder.ts';
import type { ALAdmissionReadSession } from '../../al-admission-work-backend.ts';
import type { ALOutboundAdmissionReads } from '../admission/al-outbound-admission-reads.ts';
import { readALOutboundSendGuards } from '../admission/read-al-outbound-send-guards.ts';
import { isALOutboundReceiptComplete } from '../transition-al-outbound-pending-ack.ts';
import type { ALOutboundWorkingMessages } from './read-al-outbound-working-messages.ts';

export interface ReadALOutboundResumedFallbacksInput<TPrepared> {
    readonly reads: ALOutboundAdmissionReads<TPrepared>;
    readonly session: ALAdmissionReadSession;
    /** The msgIds whose own sending still has work to run (`readALOutboundWorkingMessages`). */
    readonly working: ALOutboundWorkingMessages;
}

/** The resumed sends that hand over to WS, and each stored row the read refused instead of reading. */
export interface ALOutboundResumedFallbacks {
    readonly resumed: readonly ALMessage[];
    readonly refused: readonly ALAdmissionCorruptionError[];
}

/**
 * The sends of this pair that hand over to WS after admission (P4) and whose work still runs: each live sent row that
 * records `fallbackCarrier: 'ws'`, is neither ended nor superseded, and either still has a send to run or waits for its
 * receipt. A send that went out and asks for no receipt has nothing left to hand over. Each is the canonical envelope
 * its admission stored, with the frozen audience, the deadline and the msgId it was sent with. A row its validation
 * refuses, such as one another build wrote, is refused alone, as a corrupt record of its own message: it is returned
 * among the refused and every other row is still read.
 */
export async function readALOutboundResumedFallbacks<TPrepared>(
    input: ReadALOutboundResumedFallbacksInput<TPrepared>
): Promise<ALOutboundResumedFallbacks> {
    const stored = await input.reads.listStoredMessages(input.session);
    const handedOver = stored.flatMap(({ right: row }) =>
        row !== undefined && !row.ended && row.policy.fallbackCarrier === 'ws' ? [row.msgId] : []
    );
    const rows = await Promise.all(
        handedOver.map((msgId) => readALAdmissionVerdict(() => readResumedRow(input, msgId)))
    );
    return {
        resumed: rows.flatMap((row) => row.right ?? []),
        refused: [
            ...input.working.refused,
            ...stored.flatMap((row) => row.left ?? []),
            ...rows.flatMap((row) => row.left ?? [])
        ]
    };
}

async function readResumedRow<TPrepared>(
    input: ReadALOutboundResumedFallbacksInput<TPrepared>,
    msgId: string
): Promise<readonly ALMessage[]> {
    const { reads, session, working } = input;
    const sent = await reads.readSentMessage(session, msgId);
    if (sent === undefined) {
        return [];
    }
    const guards = await readALOutboundSendGuards(reads, session, { message: sent.msg, send: 'receipted' });
    const receiptOpen = guards.kind === 'current' && guards.receiptState !== undefined &&
        !isALOutboundReceiptComplete(guards.receiptState);
    return guards.kind === 'current' && (receiptOpen || working.working.has(msgId)) ? [sent.msg] : [];
}
