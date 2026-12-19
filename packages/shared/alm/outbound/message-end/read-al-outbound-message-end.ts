import type { ALAdmissionReadSession } from '../../al-admission-work-backend.ts';
import type { ALOutboundAdmissionReads } from '../admission/al-outbound-admission-reads.ts';
import type { ALStoredOutboundMessage } from '../admission/al-outbound-admission-validation.ts';
import type { ALOutboundHandOverRoomFloor } from '../admission/sequencing/al-outbound-room-sent-floor.ts';
import {
    readALOutboundStoredSends,
    type ALOutboundStoredSends
} from '../admission/sequencing/read-al-outbound-stored-sends.ts';
import type { ALOutboundMessageEndRead } from './to-al-outbound-message-end-bundle.ts';

/** The message an end reads, whether the end hands it over, and whether it puts its sequence on the room floor. */
export interface ALOutboundMessageEndReadInput {
    readonly msgId: string;
    readonly handsOver: boolean;
    readonly readsHandOverFloor: boolean;
}

/**
 * What one message's end reads: the rows it marks and deletes, the floor a hand-over puts its sequence on, and the
 * sends a hand-over reads to stamp who may hold the message.
 */
export interface ALOutboundStoredMessageEndRead extends ALOutboundMessageEndRead {
    /**
     * Read only for an end that puts the sequence on the floor of a row not yet ended (`readHandOverRoomFloor`);
     * undefined otherwise. An ended row's end writes no floor.
     */
    readonly handOverFloor: ALOutboundHandOverRoomFloor | undefined;
    /**
     * Read only for a hand-over that ends a row not yet ended (`computeALOutboundHandOverHolders`, which stamps nothing
     * on a row that records no recipients); undefined otherwise. After an earlier end the lane completes a send
     * without sending it, so its row no longer tells.
     */
    readonly handOverSends: ALOutboundStoredSends | undefined;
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
        return {
            storedMessage: undefined,
            messageVersion: undefined,
            handOverFloor: undefined,
            handOverSends: undefined
        };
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
    const marks = storedMessage !== undefined && !storedMessage.ended;
    const [handOverFloor, handOverSends] = await Promise.all([
        end.readsHandOverFloor && marks ? readHandOverRoomFloor(reads, session, storedMessage) : undefined,
        end.handsOver && marks ? readALOutboundStoredSends(reads, session, storedMessage) : undefined
    ]);
    return { storedMessage, clientRecord, messageVersion, pendingAck, firstHopWait, handOverFloor, handOverSends };
}

/**
 * The floor a hand-over of `stored` puts its sequence on (`toALOutboundHandOverFloorMutation`): on a shared head, for a
 * sent row whose admission recorded its recipients on a track; undefined for any other row.
 */
async function readHandOverRoomFloor<TPrepared>(
    reads: ALOutboundAdmissionReads<TPrepared>,
    session: ALAdmissionReadSession,
    stored: ALStoredOutboundMessage
): Promise<ALOutboundHandOverRoomFloor | undefined> {
    const { orderingTrackKey: trackKey, orderingSeq: seq } = stored;
    if (!reads.sharesOrderingHead || trackKey === null || seq === null || stored.sentPositions === null) {
        return undefined;
    }
    return { trackKey, seq, observed: await reads.readRoomSentFloor(session, trackKey) };
}
