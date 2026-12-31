import type { ALMessage } from '@shared/al-contracts/al-contract.ts';
import { decodePersistedALMessageValue } from '@shared/al-contracts/al-message-persistence-validation.ts';
import { parseALWireText } from '@shared/al-contracts/wire-form/parse-al-wire-text.ts';

import type {
    RoomSendCellArrival,
    RoomSendCellControl,
    RoomSendCellHandOff,
    RoomSendCellObservations,
    RoomSendCellReceipt,
    RoomSendCellUnclassifiedControl
} from './room-send-cell-observations.ts';
import { toRoomSendSocketRead, type RoomSendSocketRead } from './to-room-send-socket-read.ts';

/**
 * What a run observes of its sessions' sockets and its instances: not the ordering of its sends or its silent
 * recipients, not what it offers, nor what its stand-ins or its instances' live resend record.
 */
export type RoomSendObservedReads = Omit<
    RoomSendCellObservations,
    | 'ordering'
    | 'silentRecipientPeerIds'
    | 'sends'
    | 'resends'
    | 'acks'
    | 'sendEnds'
    | 'declinedRepairs'
    | 'liveResendByInstance'
    | 'capacityByInstance'
>;

/** One frame a session's socket read while observation lasted. */
export interface RoomSendRecordedFrame {
    /** The one observation the frame was recorded as. */
    readonly read: RoomSendSocketRead;
    /**
     * The copy its reader now owes an ACK for: the session's first read of a message another session sent that asks
     * for a receipt. Undefined for every other frame.
     */
    readonly ackOwedCopy: ALMessage | undefined;
}

/**
 * What the sockets of the sessions read and what the instances handed to their application, each appended as it
 * happened and stamped by the run's clock. It records while observation lasts and nothing after it.
 */
export class RoomSendObservationLog {
    private readonly nowMs: () => number;
    private readonly arrivals: RoomSendCellArrival[] = [];
    private readonly handOffs: RoomSendCellHandOff[] = [];
    private readonly receipts: RoomSendCellReceipt[] = [];
    private readonly controls: RoomSendCellControl[] = [];
    private readonly unclassifiedControls: RoomSendCellUnclassifiedControl[] = [];
    /** One entry for each copy a session read at least once. */
    private readonly copiesRead = new Set<string>();
    private observing = true;

    constructor(nowMs: () => number) {
        this.nowMs = nowMs;
    }

    /**
     * Records one frame a session's socket read in the one list `toRoomSendSocketRead` puts it in, at the instant
     * read here, and returns what it recorded; nothing once observation ended. Throws on a frame that is no AL
     * envelope, which the server never writes to a session's socket.
     */
    recordSocketFrame(readerPeerId: string, frame: string): RoomSendRecordedFrame | undefined {
        const message = decodePersistedALMessageValue(parseALWireText(frame));
        if (!this.observing) {
            return undefined;
        }
        const read = toRoomSendSocketRead({ message, readerPeerId, atMs: this.nowMs() });
        switch (read.kind) {
            case 'arrival':
                this.arrivals.push(read.arrival);
                return { read, ackOwedCopy: this.recordCopyRead(readerPeerId, message) ? message : undefined };
            case 'receipt':
                this.receipts.push(read.receipt);
                return { read, ackOwedCopy: undefined };
            case 'control':
                this.controls.push(read.control);
                return { read, ackOwedCopy: undefined };
            case 'unclassified-control':
                this.unclassifiedControls.push(read.unclassifiedControl);
                return { read, ackOwedCopy: undefined };
        }
    }

    recordHandOff(msgId: string, instanceIndex: number): void {
        if (this.observing) {
            this.handOffs.push({ msgId, instanceIndex, atMs: this.nowMs() });
        }
    }

    isObserving(): boolean {
        return this.observing;
    }

    /** Stops observation at the instant it reads, and returns everything recorded up to it. */
    endObservation(): RoomSendObservedReads {
        this.observing = false;
        return {
            arrivals: [...this.arrivals],
            handOffs: [...this.handOffs],
            receipts: [...this.receipts],
            controls: [...this.controls],
            unclassifiedControls: [...this.unclassifiedControls],
            observationEndedAtMs: this.nowMs()
        };
    }

    /** Whether the read is the one its reader owes an ACK for: its first of the copy, when the copy asks for one. */
    private recordCopyRead(readerPeerId: string, copy: ALMessage): boolean {
        const copyRead = JSON.stringify([readerPeerId, copy.id.msgId]);
        const isFirstRead = !this.copiesRead.has(copyRead);
        this.copiesRead.add(copyRead);
        const asksForReceipt = copy.delivery !== undefined && copy.delivery.ack !== 'none';
        return isFirstRead && asksForReceipt && copy.id.senderId !== readerPeerId;
    }
}
