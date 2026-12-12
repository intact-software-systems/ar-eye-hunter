import { AL_MESSAGE_RESOURCE_LIMITS } from '../../../../al-contracts/al-message-resource-limits.ts';
import {
    mayALOutboundSendsReach,
    type ALOutboundObservedMessageSends
} from './to-al-outbound-priors-past-superseded.ts';

/**
 * The most sequences a report's set-back reads, one repair page: the reported one, and the lower ones its recipients
 * stood at before it.
 */
export const AL_OUTBOUND_RECORDED_SET_BACK_WALK_LIMIT = AL_MESSAGE_RESOURCE_LIMITS.repairPageMessages;

/** The recording carrier pair's row of one sequence of a track: its sends, and where its recipients stood before it. */
export interface ALOutboundRecordedSequence extends ALOutboundObservedMessageSends {
    readonly seq: number;
    /**
     * Each recipient's position on the track as the row's recording read it, `0` for one never sent the track; `null`
     * for a row that recorded none.
     */
    readonly sentPositions: Readonly<Record<string, number>> | null;
}

/** What a report's set-back read of the recording carrier pair's track (`readALOutboundRecordedSetBack`). */
export interface ALOutboundRecordedSetBackRead {
    /** The sequences of the track the pair holds a live index row for, ascending. */
    readonly recordedSeqs: readonly number[];
    /** The pair's rows the read found: the reported sequence's, and those its recipients stood at below it. */
    readonly sequences: readonly ALOutboundRecordedSequence[];
    /**
     * The sequences a recipient stood at that the pair indexes no row of and the reporting pair does: that pair minted
     * them, so the recording pair carried them to nobody.
     */
    readonly otherCarrierSeqs: readonly number[];
}

/** The recipients the recording carrier pair holds at `seq` that the report does not name among those the server sent it. */
export function toALOutboundSetBackRecipientPeerIds(
    recordedPositions: Readonly<Record<string, number>>,
    seq: number,
    reachedPeerIds: readonly string[]
): readonly string[] {
    return Object.keys(recordedPositions).filter((recipientPeerId) =>
        recordedPositions[recipientPeerId] === seq && !reachedPeerIds.includes(recipientPeerId)
    );
}

/**
 * The sequence the recording carrier pair's row of `recipientPeerId` holds once the server sent it nothing of `seq`:
 * the highest sequence at or below `seq` the read cannot rule out for it, `0` for none. The walk steps down only on
 * proof (`toALOutboundRuledOutPriorSeq`) and stops everywhere else, so the row never names a sequence below one the
 * pair may have transported to the recipient (R7's latest-wins rule, D1108): at a sequence a send may have reached it
 * with, at one whose row the read did not find (its message expired, or the walk reached its limit), and at one
 * nothing lies below.
 */
export function resolveALOutboundRecordedSetBackSeq(
    read: ALOutboundRecordedSetBackRead,
    seq: number,
    recipientPeerId: string
): number {
    let heldSeq = seq;
    for (;;) {
        const priorSeq = toALOutboundRuledOutPriorSeq(read, heldSeq, recipientPeerId);
        if (priorSeq === undefined || priorSeq >= heldSeq) {
            return heldSeq;
        }
        heldSeq = priorSeq;
    }
}

/**
 * Where the recipient stood below `heldSeq`, when the pair carried it nothing of `heldSeq`; undefined when that is
 * not proven. A row none of whose sends may have reached the recipient (`mayALOutboundSendsReach`) names the position
 * its recording read. A row that recorded no position of the recipient never served it, and a sequence the other
 * carrier minted was never the pair's: below either, the recipient stood no higher than the next sequence the pair
 * indexes.
 */
function toALOutboundRuledOutPriorSeq(
    read: ALOutboundRecordedSetBackRead,
    heldSeq: number,
    recipientPeerId: string
): number | undefined {
    const indexedBelow = read.recordedSeqs.findLast((recordedSeq) => recordedSeq < heldSeq);
    const sequence = read.sequences.find((candidate) => candidate.seq === heldSeq);
    if (sequence === undefined) {
        return read.otherCarrierSeqs.includes(heldSeq) ? indexedBelow : undefined;
    }
    return mayALOutboundSendsReach(sequence, recipientPeerId)
        ? undefined
        : sequence.sentPositions?.[recipientPeerId] ?? indexedBelow;
}
