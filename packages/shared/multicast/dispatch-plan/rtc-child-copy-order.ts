import { readALTargetGroupRef, toALGroupTargetKey, type ALMessage } from '../../al-contracts/al-contract.ts';
import { toALSendStreamKey } from '../../al-contracts/publication/to-al-publication-stream-key.ts';
import { LatestRepository } from '../../cache/LatestRepository.ts';

/** One copy: a message on its way to one child, in the stream it keeps its order in. */
export interface RtcChildCopy {
    readonly childPeerId: string;
    readonly streamKey: string;
    /** The message's sender and id: an id alone is one sender's. */
    readonly copyKey: string;
    readonly msgId: string;
}

interface RtcChildCopyRecord {
    readonly copy: RtcChildCopy;
    readonly endsAtMs: number;
    readonly failed: boolean;
    /** The place in the order: the copy leaves before those of its stream with a later one. */
    readonly place: number;
}

/**
 * How long a recorded copy stays recorded without a run of its row. A held row runs every few seconds, and one whose
 * claim was lost once its lease of 10 s ended, so a copy silent for longer has no row left and holds up no successor.
 */
const RTC_CHILD_COPY_RECORD_MS = 30_000;

/** How long a copy keeps its place after its first failed submission: its row's quick attempts all fall in it. */
const RTC_FAILED_CHILD_COPY_RECORD_MS = 100;

/** A message's identity at a session, whose own and relayed messages have many senders. */
export function toRtcChildCopyKey({ id }: ALMessage): string {
    return JSON.stringify([id.senderId, id.msgId]);
}

/**
 * The copy of `msg` to one child. Its stream is what its receiver keeps in order: the room, the sender, and the
 * sender's channel. Copies of different streams never wait for each other.
 */
export function toRtcChildCopy(msg: ALMessage, childPeerId: string): RtcChildCopy {
    const roomRef = readALTargetGroupRef(msg);
    const roomKey = roomRef === undefined ? null : toALGroupTargetKey(roomRef);
    return {
        childPeerId,
        streamKey: JSON.stringify([roomKey, msg.id.senderId, toALSendStreamKey(msg)]),
        copyKey: toRtcChildCopyKey(msg),
        msgId: msg.id.msgId
    };
}

/** The unsent copies of a session per child, those of each stream in the order they are to leave. */
export class RtcChildCopyOrder {
    /** Per child, the record of each copy by its key. */
    private readonly recordsByChildPeerId = new Map<string, Map<string, RtcChildCopyRecord>>();

    /** The places of messages admitted before a copy of theirs was planned. */
    private readonly reservedPlaces = new LatestRepository<string, number>();
    private lastPlace = 0;

    /** Keeps the next place for the message's copies, which are planned later. */
    reserve(copyKey: string, period: Readonly<{ nowMs: number; endsAtMs: number; }>): void {
        this.lastPlace += 1;
        this.reservedPlaces.acceptAt({
            key: copyKey,
            value: this.lastPlace,
            nowEpochMs: period.nowMs,
            expireAtEpochMs: period.endsAtMs
        });
    }

    /**
     * Records the copy behind every other of its stream, or in the place kept for its message; one recorded already
     * keeps its place, for longer.
     */
    record(copy: RtcChildCopy, nowMs: number): void {
        const records = this.getRecords(copy.childPeerId, nowMs);
        const recorded = records.get(copy.copyKey);
        if (recorded?.failed !== true) {
            this.lastPlace += 1;
            const place = recorded?.place ?? this.reservedPlaces.readAt(copy.copyKey, nowMs) ?? this.lastPlace;
            records.set(copy.copyKey, { copy, endsAtMs: nowMs + RTC_CHILD_COPY_RECORD_MS, failed: false, place });
            this.recordsByChildPeerId.set(copy.childPeerId, records);
        }
    }

    /** From its first failure on, a copy keeps its place through its quick attempts alone. */
    recordFailure(copy: RtcChildCopy, nowMs: number): void {
        const records = this.getRecords(copy.childPeerId, nowMs);
        const recorded = records.get(copy.copyKey);
        if (recorded?.failed === false) {
            records.set(copy.copyKey, {
                ...recorded,
                endsAtMs: nowMs + RTC_FAILED_CHILD_COPY_RECORD_MS,
                failed: true
            });
        }
    }

    has({ childPeerId, copyKey }: RtcChildCopy, nowMs: number): boolean {
        return this.getRecords(childPeerId, nowMs).has(copyKey);
    }

    hasStream({ childPeerId, streamKey }: RtcChildCopy, nowMs: number): boolean {
        return [...this.getRecords(childPeerId, nowMs).values()].some(({ copy }) => copy.streamKey === streamKey);
    }

    remove({ childPeerId, copyKey }: RtcChildCopy): void {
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
        const records = [...this.getRecords(childPeerId, nowMs)].sort(([, left], [, right]) =>
            left.place - right.place
        );
        for (const [copyKey, { copy }] of records) {
            if (!firstKeyByStreamKey.has(copy.streamKey)) {
                firstKeyByStreamKey.set(copy.streamKey, copyKey);
            }
        }
        return new Set(firstKeyByStreamKey.values());
    }

    /** The child's records that have not ended; those that have lose their place here. */
    private getRecords(childPeerId: string, nowMs: number): Map<string, RtcChildCopyRecord> {
        const records = this.recordsByChildPeerId.get(childPeerId) ?? new Map<string, RtcChildCopyRecord>();
        for (const { copy, endsAtMs } of records.values()) {
            if (endsAtMs <= nowMs) {
                this.remove(copy);
            }
        }
        return records;
    }
}
