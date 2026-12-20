import { ALAdmissionCorruptionError } from '../../../al-admission-decoder.ts';
import { decodeALAdmissionNumber, decodeALAdmissionRecord } from '../../../al-admission-value-validation.ts';
import { decodeALOutboundDroppedPositionKey } from '../al-outbound-ordering-track-keys.ts';

/**
 * What a `dropped-position` row holds: the prior a handed-over sequence stated for a recipient its WS dequeue did not
 * send it, `0` for one that sequence stated was sent nothing before.
 */
export interface ALOutboundDroppedPositionRow {
    readonly priorSeq: number;
}

/**
 * One track's dropped positions: for each recipient, each handed-over sequence the WS dequeue did not send it, and the
 * prior that sequence stated for it.
 */
export type ALOutboundDroppedPositions = Readonly<Record<string, ReadonlyMap<number, number>>>;

export function decodeALOutboundDroppedPositionRow(value: unknown): ALOutboundDroppedPositionRow {
    const priorSeq = decodeALAdmissionNumber(decodeALAdmissionRecord(value, ['priorSeq']).priorSeq);
    if (priorSeq < 0) {
        throw new TypeError('Stored outbound dropped position is invalid');
    }
    return { priorSeq };
}

/**
 * The listed `dropped-position` rows of one track by recipient. A key that names no recipient and sequence is corrupt,
 * and so is a prior at or above its sequence, which no report writes.
 */
export function toALOutboundDroppedPositions(
    namespace: string,
    trackKey: string,
    rows: readonly { readonly key: string; readonly value: ALOutboundDroppedPositionRow; }[]
): ALOutboundDroppedPositions {
    const positions: Record<string, Map<number, number>> = {};
    for (const { key, value } of rows) {
        const dropped = decodeALOutboundDroppedPositionKey(namespace, trackKey, key);
        if (dropped === undefined || value.priorSeq >= dropped.seq) {
            throw new ALAdmissionCorruptionError(key, new TypeError('Dropped-position row is invalid'));
        }
        const priors = positions[dropped.recipientPeerId] ?? new Map<number, number>();
        priors.set(dropped.seq, value.priorSeq);
        positions[dropped.recipientPeerId] = priors;
    }
    return positions;
}

/**
 * The last sequence a recipient was really sent, from the last one a carrier recorded it at: a recorded sequence the
 * WS dequeue did not send it reads the prior that sequence stated, and so on down while that one was not sent it
 * either. A row the store's expiry removed reads as sent. The walk steps only down, so it visits each of the
 * recipient's notes at most once and ends whatever they hold; a note whose prior is not below its sequence, which the
 * list decoder refuses, stops it there.
 */
export function resolveALOutboundDroppedPriorSeq(
    dropped: ALOutboundDroppedPositions,
    recipientPeerId: string,
    recordedSeq: number
): number {
    const priors = dropped[recipientPeerId];
    let seq = recordedSeq;
    for (let prior = priors?.get(seq); prior !== undefined && prior < seq; prior = priors?.get(seq)) {
        seq = prior;
    }
    return seq;
}
