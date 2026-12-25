import { readALTargetGroupRef, toALGroupTargetKey, type ALMessage } from '../../al-contracts/al-contract.ts';
import { toALSendStreamKey } from '../../al-contracts/publication/to-al-publication-stream-key.ts';

/** One relayed copy: a message on its way to one child, in the stream it keeps its order in. */
export interface RtcRelayedCopy {
    readonly childPeerId: string;
    readonly streamKey: string;
    readonly msgId: string;
}

interface RtcRelayCopyRecord {
    readonly streamKey: string;
    readonly endsAtMs: number;
    readonly failed: boolean;
}

/**
 * How long a recorded copy stays recorded without a run of its row. A held row runs every few seconds, and one whose
 * claim was lost once its lease of 10 s ended, so a copy silent for longer has no row left and holds up no successor.
 */
const RTC_RELAY_COPY_RECORD_MS = 30_000;

/** How long a copy keeps its place after its first failed submission: its row's quick attempts all fall in it. */
const RTC_RELAY_FAILED_COPY_RECORD_MS = 100;

/**
 * The copy of `msg` to one child. Its stream is what its receiver keeps in order: the room, the sender, and the
 * sender's channel. Copies of different streams never wait for each other.
 */
export function toRtcRelayedCopy(msg: ALMessage, childPeerId: string): RtcRelayedCopy {
    const roomRef = readALTargetGroupRef(msg);
    const roomKey = roomRef === undefined ? null : toALGroupTargetKey(roomRef);
    return {
        childPeerId,
        streamKey: JSON.stringify([roomKey, msg.id.senderId, toALSendStreamKey(msg)]),
        msgId: msg.id.msgId
    };
}

/** The unsent copies of a relay per child, those of each stream in the order they are to leave. */
export class RtcRelayCopyOrder {
    /** Per child, the record of each copy by its message id. */
    private readonly recordsByChildPeerId = new Map<string, Map<string, RtcRelayCopyRecord>>();

    /** Records the copy behind every other of its stream; one recorded already keeps its place, for longer. */
    record({ childPeerId, streamKey, msgId }: RtcRelayedCopy, nowMs: number): void {
        const records = this.getRecords(childPeerId, nowMs);
        if (records.get(msgId)?.failed !== true) {
            records.set(msgId, { streamKey, endsAtMs: nowMs + RTC_RELAY_COPY_RECORD_MS, failed: false });
            this.recordsByChildPeerId.set(childPeerId, records);
        }
    }

    /** From its first failure on, a copy keeps its place through its quick attempts alone. */
    recordFailure({ childPeerId, msgId }: RtcRelayedCopy, nowMs: number): void {
        const records = this.getRecords(childPeerId, nowMs);
        const record = records.get(msgId);
        if (record?.failed === false) {
            records.set(msgId, { ...record, endsAtMs: nowMs + RTC_RELAY_FAILED_COPY_RECORD_MS, failed: true });
        }
    }

    has({ childPeerId, msgId }: RtcRelayedCopy, nowMs: number): boolean {
        return this.getRecords(childPeerId, nowMs).has(msgId);
    }

    hasStream({ childPeerId, streamKey }: RtcRelayedCopy, nowMs: number): boolean {
        return [...this.getRecords(childPeerId, nowMs).values()].some((record) => record.streamKey === streamKey);
    }

    remove({ childPeerId, msgId }: Pick<RtcRelayedCopy, 'childPeerId' | 'msgId'>): void {
        const records = this.recordsByChildPeerId.get(childPeerId);
        records?.delete(msgId);
        if (records?.size === 0) {
            this.recordsByChildPeerId.delete(childPeerId);
        }
    }

    /** The unsent copies to the child, over all its streams. */
    count(childPeerId: string, nowMs: number): number {
        return this.getRecords(childPeerId, nowMs).size;
    }

    /** The children with a copy of the message recorded. */
    getChildPeerIds(msgId: string): readonly string[] {
        return [...this.recordsByChildPeerId].filter(([, records]) => records.has(msgId)).map(([childPeerId]) =>
            childPeerId
        );
    }

    /** The messages whose copies leave next to the child, one per stream. */
    getFirstMsgIds(childPeerId: string, nowMs: number): ReadonlySet<string> {
        const firstMsgIdByStreamKey = new Map<string, string>();
        for (const [msgId, { streamKey }] of this.getRecords(childPeerId, nowMs)) {
            if (!firstMsgIdByStreamKey.has(streamKey)) {
                firstMsgIdByStreamKey.set(streamKey, msgId);
            }
        }
        return new Set(firstMsgIdByStreamKey.values());
    }

    /** The child's records that have not ended; those that have lose their place here. */
    private getRecords(childPeerId: string, nowMs: number): Map<string, RtcRelayCopyRecord> {
        const records = this.recordsByChildPeerId.get(childPeerId) ?? new Map<string, RtcRelayCopyRecord>();
        for (const [msgId, record] of records) {
            if (record.endsAtMs <= nowMs) {
                this.remove({ childPeerId, msgId });
            }
        }
        return records;
    }
}
