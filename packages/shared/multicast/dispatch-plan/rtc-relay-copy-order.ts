import { readALTargetGroupRef, toALGroupTargetKey, type ALMessage } from '../../al-contracts/al-contract.ts';
import { toALSendStreamKey } from '../../al-contracts/publication/to-al-publication-stream-key.ts';

/** One relayed copy: a message on its way to one child, in the stream it keeps its order in. */
export interface RtcRelayedCopy {
    readonly childPeerId: string;
    readonly streamKey: string;
    /** The message's sender and id: an id alone is one sender's. */
    readonly copyKey: string;
    readonly msgId: string;
}

interface RtcRelayCopyRecord {
    readonly copy: RtcRelayedCopy;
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

/** A message's identity at a relay, whose messages have many senders. */
export function toRtcRelayedMessageKey({ id }: ALMessage): string {
    return JSON.stringify([id.senderId, id.msgId]);
}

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
        copyKey: toRtcRelayedMessageKey(msg),
        msgId: msg.id.msgId
    };
}

/** The unsent copies of a relay per child, those of each stream in the order they are to leave. */
export class RtcRelayCopyOrder {
    /** Per child, the record of each copy by its key. */
    private readonly recordsByChildPeerId = new Map<string, Map<string, RtcRelayCopyRecord>>();

    /** Records the copy behind every other of its stream; one recorded already keeps its place, for longer. */
    record(copy: RtcRelayedCopy, nowMs: number): void {
        const records = this.getRecords(copy.childPeerId, nowMs);
        if (records.get(copy.copyKey)?.failed !== true) {
            records.set(copy.copyKey, { copy, endsAtMs: nowMs + RTC_RELAY_COPY_RECORD_MS, failed: false });
            this.recordsByChildPeerId.set(copy.childPeerId, records);
        }
    }

    /** From its first failure on, a copy keeps its place through its quick attempts alone. */
    recordFailure(copy: RtcRelayedCopy, nowMs: number): void {
        const records = this.getRecords(copy.childPeerId, nowMs);
        if (records.get(copy.copyKey)?.failed === false) {
            records.set(copy.copyKey, { copy, endsAtMs: nowMs + RTC_RELAY_FAILED_COPY_RECORD_MS, failed: true });
        }
    }

    has({ childPeerId, copyKey }: RtcRelayedCopy, nowMs: number): boolean {
        return this.getRecords(childPeerId, nowMs).has(copyKey);
    }

    hasStream({ childPeerId, streamKey }: RtcRelayedCopy, nowMs: number): boolean {
        return [...this.getRecords(childPeerId, nowMs).values()].some(({ copy }) => copy.streamKey === streamKey);
    }

    remove({ childPeerId, copyKey }: RtcRelayedCopy): void {
        const records = this.recordsByChildPeerId.get(childPeerId);
        records?.delete(copyKey);
        if (records?.size === 0) {
            this.recordsByChildPeerId.delete(childPeerId);
        }
    }

    /** Removes the copies of every message with the id, whoever sent it. */
    removeMessage(msgId: string): void {
        const records = [...this.recordsByChildPeerId.values()].flatMap((byCopyKey) => [...byCopyKey.values()]);
        records.filter(({ copy }) => copy.msgId === msgId).forEach(({ copy }) => this.remove(copy));
    }

    /** The unsent copies to the child, over all its streams. */
    count(childPeerId: string, nowMs: number): number {
        return this.getRecords(childPeerId, nowMs).size;
    }

    /** The keys of the copies that leave next to the child, one per stream. */
    getFirstCopyKeys(childPeerId: string, nowMs: number): ReadonlySet<string> {
        const firstKeyByStreamKey = new Map<string, string>();
        for (const [copyKey, { copy }] of this.getRecords(childPeerId, nowMs)) {
            if (!firstKeyByStreamKey.has(copy.streamKey)) {
                firstKeyByStreamKey.set(copy.streamKey, copyKey);
            }
        }
        return new Set(firstKeyByStreamKey.values());
    }

    /** The child's records that have not ended; those that have lose their place here. */
    private getRecords(childPeerId: string, nowMs: number): Map<string, RtcRelayCopyRecord> {
        const records = this.recordsByChildPeerId.get(childPeerId) ?? new Map<string, RtcRelayCopyRecord>();
        for (const { copy, endsAtMs } of records.values()) {
            if (endsAtMs <= nowMs) {
                this.remove(copy);
            }
        }
        return records;
    }
}
