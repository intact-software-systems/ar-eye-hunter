import {
    decodeALAdmissionCountRecord,
    decodeALAdmissionNumber,
    decodeALAdmissionRecord
} from '../../al-admission-value-validation.ts';

/** A sequence one ordering track has reached: its head, or the last one sent to one of its recipients. */
export interface ALOutboundTrackPositionRow {
    readonly seq: number;
}

export function decodeALOutboundTrackPositionRow(value: unknown): ALOutboundTrackPositionRow {
    const seq = decodeALAdmissionNumber(decodeALAdmissionRecord(value, ['seq']).seq);
    if (seq < 1) {
        throw new TypeError('Stored outbound track position is invalid');
    }
    return { seq };
}

/**
 * A track's head: the sequence it reached, and whether its receivers store its messages (`local-inbox`). A receiver
 * keeps stored and unstored copies in separate records, so one track carries only one of them; a head written before
 * the track recorded it lacks the field, and its next mint fixes it.
 */
export interface ALOutboundOrderingHeadRow extends ALOutboundTrackPositionRow {
    readonly storedAtReceiver?: boolean;
}

export function decodeALOutboundOrderingHeadRow(value: unknown): ALOutboundOrderingHeadRow {
    const record = decodeALAdmissionRecord(value, ['seq'], ['storedAtReceiver']);
    const { seq } = decodeALOutboundTrackPositionRow({ seq: record.seq });
    const storedAtReceiver = record.storedAtReceiver;
    if (storedAtReceiver === undefined) {
        return { seq };
    }
    if (typeof storedAtReceiver !== 'boolean') {
        throw new TypeError('Stored outbound ordering head is invalid');
    }
    return { seq, storedAtReceiver };
}

/**
 * The recipients' positions a sent row's first recording read, `0` for one never sent the track. Nothing recorded
 * reads `null`: a stored row or payload omits the field, and an effect payload not yet stored holds `null`, which the
 * effect store decodes before it writes.
 */
export function decodeALOutboundSentPositionRecord(value: unknown): Readonly<Record<string, number>> | null {
    return value === undefined || value === null
        ? null
        : decodeALAdmissionCountRecord(value, 'outbound sent positions');
}
