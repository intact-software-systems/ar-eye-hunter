import type { ALOutboundAdmissionStore, ALOutboundCommitBundle } from '../admission/al-outbound-admission-store.ts';
import { toALOutboundHandOverFloorMutation } from '../admission/sequencing/al-outbound-room-sent-floor.ts';
import { toALOutboundEndReceiptBundle } from '../control/to-al-outbound-end-receipt-bundle.ts';
import type { ALOutboundEndedReason, ALOutboundSendControls } from '../lane/al-outbound-send-controls.ts';
import { computeALOutboundHandOverHolders } from './compute-al-outbound-hand-over-holders.ts';
import type { ALOutboundStoredMessageEndRead } from './read-al-outbound-message-end.ts';
import { toALOutboundMessageEndBundle } from './to-al-outbound-message-end-bundle.ts';

/**
 * What ending a message wrote: the stored row was marked ended, there was no row to mark (none in this store, one
 * already ended, or one whose retention ran out under the commit), or the sender's fence moved under the commit,
 * which names the message's deadline for the end retained as work.
 */
export type ALOutboundMessageEndOutcome =
    | Readonly<{ kind: 'ended' | 'nothing-to-end'; }>
    | Readonly<{ kind: 'conflict'; expiresAtMs: number; }>;

/** One message's end, and when it puts a handed-over sequence on the room floor. */
export interface ALOutboundMessageEndWrite {
    readonly msgId: string;
    readonly endedReason: ALOutboundEndedReason;
    /**
     * The time of the page's own end of a hand-over, which runs before the WS leg admits the message: its commit puts
     * the sequence on the room floor (`toALOutboundHandOverFloorMutation`). Undefined for a cancel, and for an end
     * retained as work, which may run after the WS leg's report took the sequence off the floor: that admission put
     * it there.
     */
    readonly handOverFloorAtMs: number | undefined;
    /** Read after the end's store read: a send this page completed unsent since still counts as unsent. */
    readonly sendControls: Pick<ALOutboundSendControls, 'readUnsentHandedOverSendIds'>;
}

/**
 * Ends one message in a commit of its own with the bundle every terminal settlement commits, and states nothing:
 * the caller already stated the cancel, and a hand-over states none. A row already ended is not marked again: a cancel
 * of it writes nothing, a hand-over deletes only its receipt row.
 */
export async function writeALOutboundMessageEnd<TPrepared>(
    admissionStore: ALOutboundAdmissionStore<TPrepared>,
    end: ALOutboundMessageEndWrite
): Promise<ALOutboundMessageEndOutcome> {
    const handsOver = end.endedReason === 'handed-over';
    const read = await admissionStore.readMessageEnd({
        msgId: end.msgId,
        handsOver,
        readsHandOverFloor: handsOver && end.handOverFloorAtMs !== undefined
    });
    const stored = read.storedMessage;
    const bundle = toEndedReasonBundle<TPrepared>(end, read);
    if (stored === undefined || bundle === undefined) {
        return { kind: 'nothing-to-end' };
    }
    const status = await admissionStore.commitBundle(bundle);
    if (status === 'conflict') {
        return { kind: 'conflict', expiresAtMs: stored.reference.expiresAtMs };
    }
    return { kind: status === 'committed' ? 'ended' : 'nothing-to-end' };
}

/**
 * A cancel keeps the receipt row as every end does. A hand-over deletes it: the carrier the message moves to owns its
 * receipt now. It does so even on a row an earlier end marked, as when a message whose RTC receipt was exhausted is
 * handed to WS. A hand-over that marks the row puts its sequence on the room floor too, and stamps on the row the
 * recipients that may hold the message, ending the sends no carrier claimed (`computeALOutboundHandOverHolders`).
 */
function toEndedReasonBundle<TPrepared>(
    end: ALOutboundMessageEndWrite,
    read: ALOutboundStoredMessageEndRead
): ALOutboundCommitBundle<TPrepared> | undefined {
    const { msgId } = end;
    const stored = read.storedMessage;
    if (stored === undefined) {
        return undefined;
    }
    const senderId = stored.reference.senderId;
    const deletesReceipt = end.endedReason === 'handed-over' && read.pendingAck !== undefined;
    if (stored.ended) {
        return deletesReceipt ? toALOutboundEndReceiptBundle(senderId, msgId, read) : undefined;
    }
    const holders = read.handOverSends === undefined
        ? undefined
        : computeALOutboundHandOverHolders({
            stored,
            sends: read.handOverSends,
            unsentSendIds: end.sendControls.readUnsentHandedOverSendIds(msgId),
            receipt: read.pendingAck
        });
    const bundle = toALOutboundMessageEndBundle<TPrepared>({
        senderId,
        msgId,
        stored: holders === undefined ? stored : { ...stored, mayHoldPeerIds: holders.mayHoldPeerIds },
        expectedVersion: read.clientRecord?.version,
        messageVersion: read.messageVersion,
        openReceipt: read.pendingAck,
        firstHopWait: read.firstHopWait
    });
    const floor = read.handOverFloor === undefined || end.handOverFloorAtMs === undefined
        ? []
        : [toALOutboundHandOverFloorMutation(read.handOverFloor, stored.reference.expiresAtMs, end.handOverFloorAtMs)];
    const receipt = deletesReceipt ? [{ kind: 'delete-pending-ack', originPeerId: senderId, msgId } as const] : [];
    return { ...bundle, mutations: [...bundle.mutations, ...receipt, ...floor], endedSends: holders?.endedSends ?? [] };
}
