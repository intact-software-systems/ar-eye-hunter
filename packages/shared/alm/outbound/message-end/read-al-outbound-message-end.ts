import type { ALAdmissionReadSession } from '../../al-admission-work-backend.ts';
import type { ALOutboundAdmissionReads } from '../admission/al-outbound-admission-reads.ts';
import type { ALOutboundHandOverRoomFloor } from '../admission/sequencing/al-outbound-room-sent-floor.ts';
import type { ALOutboundMessageEndRead } from './to-al-outbound-message-end-bundle.ts';

/** The message an end reads, and whether it puts a handed-over sequence on the room floor. */
export interface ALOutboundMessageEndReadInput {
    readonly msgId: string;
    readonly readsHandOverFloor: boolean;
}

/** What one message's end reads: the rows it marks and deletes, and the floor a hand-over puts its sequence on. */
export interface ALOutboundStoredMessageEndRead extends ALOutboundMessageEndRead {
    /** Read only for an end that puts the sequence on the floor (`readHandOverRoomFloor`); undefined otherwise. */
    readonly handOverFloor: ALOutboundHandOverRoomFloor | undefined;
}

/**
 * What the end of one message marks and deletes, read without planning the message. A message with no stored row
 * reads nothing else: its row names the sender whose fence and receipt the end needs.
 */
export async function readALOutboundMessageEnd<TPrepared>(
    reads: ALOutboundAdmissionReads<TPrepared>,
    session: ALAdmissionReadSession,
    end: ALOutboundMessageEndReadInput
): Promise<ALOutboundStoredMessageEndRead> {
    const { msgId } = end;
    const senderId = (await reads.readStoredMessage(session, msgId))?.reference.senderId;
    if (senderId === undefined) {
        return { storedMessage: undefined, messageVersion: undefined, handOverFloor: undefined };
    }
    const [clientRecord, messageVersion] = await Promise.all([
        reads.readClientRecord(session, senderId),
        reads.readMessageVersion(session, { originPeerId: senderId, msgId })
    ]);
    // Read after the versions that fence it, as `readRepairMessage` reads it, so they agree.
    const [storedMessage, pendingAck, firstHopWait] = await Promise.all([
        reads.readStoredMessage(session, msgId),
        reads.readPendingAck(session, { originPeerId: senderId, msgId }),
        reads.readFirstHopWait(session, msgId)
    ]);
    const handOverFloor = end.readsHandOverFloor && storedMessage !== undefined
        ? await reads.readHandOverRoomFloor(session, storedMessage)
        : undefined;
    return { storedMessage, clientRecord, messageVersion, pendingAck, firstHopWait, handOverFloor };
}
