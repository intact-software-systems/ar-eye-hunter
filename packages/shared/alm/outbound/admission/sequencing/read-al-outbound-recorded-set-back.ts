import type { ALOrderingReportPayload } from '../../../../al-contracts/al-control.ts';
import type { ALOrderingIndexedSequence } from '../../lane/compute-al-outbound-group-sent-positions.ts';
import {
    readALOutboundObservedSentRow,
    type ALOutboundObservedSentRowReads
} from './read-al-outbound-sent-position-record.ts';
import {
    AL_OUTBOUND_RECORDED_SET_BACK_WALK_LIMIT,
    resolveALOutboundRecordedSetBackSeq,
    toALOutboundSetBackRecipientPeerIds,
    type ALOutboundRecordedSequence,
    type ALOutboundRecordedSetBackRead
} from './resolve-al-outbound-recorded-set-back-seq.ts';

/** The reads of a report's set-back, bound to its session and its track: the recording carrier pair's rows, and one of the reporting pair's own. */
export interface ALOutboundRecordedSetBackReads<TPrepared> extends ALOutboundObservedSentRowReads<TPrepared> {
    /** The recording pair's live index rows of the track. */
    readonly listRecordedSequences: () => Promise<readonly ALOrderingIndexedSequence[]>;
    /** The message the reporting pair's own index row of one sequence names. */
    readonly readOwnOrderingMessageId: (seq: number) => Promise<string | undefined>;
}

export interface ReadALOutboundRecordedSetBackInput {
    readonly report: Pick<ALOrderingReportPayload, 'msgId' | 'seq'>;
    /** Every recipient's own sent position of the recording pair on the report's track. */
    readonly recordedPositions: Readonly<Record<string, number>>;
    /** The sessions the report names the server sent the sequence. */
    readonly reachedPeerIds: readonly string[];
}

/**
 * What a report's set-back reads of the recording carrier pair (D1108): its row of the reported message, read as
 * `readALOutboundObservedSentRow` reads a superseded one, and its index of the track; then, for each recipient none of
 * that row's sends may have reached, the sequence it stood at before, and so on down until every recipient stands at a
 * sequence that cannot be ruled out for it (`resolveALOutboundRecordedSetBackSeq`). A sequence the pair indexes costs
 * its sent row, its canonical row and one read per send; one it does not costs the reporting pair's own index row,
 * which says whether that pair minted it. The sequences of one round are read in parallel, at most
 * `AL_OUTBOUND_RECORDED_SET_BACK_WALK_LIMIT` in all. Undefined when the report sets nobody back: the pair holds no such
 * recipient, or its row of the reported message is gone.
 */
export async function readALOutboundRecordedSetBack<TPrepared>(
    reads: ALOutboundRecordedSetBackReads<TPrepared>,
    input: ReadALOutboundRecordedSetBackInput
): Promise<ALOutboundRecordedSetBackRead | undefined> {
    const { report } = input;
    const recipientPeerIds = toALOutboundSetBackRecipientPeerIds(
        input.recordedPositions,
        report.seq,
        input.reachedPeerIds
    );
    if (recipientPeerIds.length === 0) {
        return undefined;
    }
    const [reported, indexed] = await Promise.all([
        readALOutboundRecordedSequence(reads, report.seq, report.msgId),
        reads.listRecordedSequences()
    ]);
    if (reported === undefined) {
        return undefined;
    }
    const sequences = [reported];
    const otherCarrierSeqs: number[] = [];
    const readSeqs = new Set([report.seq]);
    const toRead = (): ALOutboundRecordedSetBackRead => ({
        recordedSeqs: indexed.map((sequence) => sequence.seq),
        sequences,
        otherCarrierSeqs
    });
    // The sequences the recipients now stand at that no round has read, within what is left of the walk's limit.
    const toUnreadSeqs = (): readonly number[] =>
        [
            ...new Set(
                recipientPeerIds.map((peerId) => resolveALOutboundRecordedSetBackSeq(toRead(), report.seq, peerId))
            )
        ]
            .filter((seq) => seq > 0 && !readSeqs.has(seq))
            .slice(0, AL_OUTBOUND_RECORDED_SET_BACK_WALK_LIMIT - readSeqs.size);
    for (let unreadSeqs = toUnreadSeqs(); unreadSeqs.length > 0; unreadSeqs = toUnreadSeqs()) {
        await Promise.all(unreadSeqs.map(async (seq) => {
            const msgId = indexed.find((sequence) => sequence.seq === seq)?.msgId;
            if (msgId === undefined) {
                return await reads.readOwnOrderingMessageId(seq) === undefined ? undefined : otherCarrierSeqs.push(seq);
            }
            const sequence = await readALOutboundRecordedSequence(reads, seq, msgId);
            return sequence === undefined ? undefined : sequences.push(sequence);
        }));
        unreadSeqs.forEach((seq) => readSeqs.add(seq));
    }
    return toRead();
}

/** The pair's row of the message its index names at `seq`, with its sends; undefined when the row or its canonical row is gone. */
async function readALOutboundRecordedSequence<TPrepared>(
    reads: ALOutboundObservedSentRowReads<TPrepared>,
    seq: number,
    msgId: string
): Promise<ALOutboundRecordedSequence | undefined> {
    const row = await readALOutboundObservedSentRow(reads, msgId);
    return row.stored === undefined || row.canonical === undefined
        ? undefined
        : { seq, ended: row.stored.ended, sends: row.sends, sentPositions: row.stored.sentPositions };
}
