import type { ApiJsonValue } from '@shared/api/api-json-value.ts';
import { Either, EitherCollectors } from '@shared/resilience/Either.ts';

import { ALM_INBOUND_MESSAGE_TOPICS } from '../../../alm/messages-received/observe-alm-matching-messages.ts';
import {
    decodeFiniteNumber,
    decodeNonBlankText,
    decodePositiveInteger,
    decodeRecord
} from '../../../runtime/decode-runtime-result-values.ts';

import type { PublicationWorkloadArrival } from './compute-publication-workload-churn-figures.ts';
import { PUBLICATION_WORKLOAD_FRAME_TYPE_ID } from './to-publication-workload-payload.ts';

/**
 * The rows of a recorder's `events.jsonl` that are `agentId`'s frame copies, in the file's order: an inbound message of
 * the family's frame type on either carrier. Every other row is another kind of event, so it is left out, not refused.
 */
export function resolvePublicationWorkloadArrivalRows(
    rows: readonly ApiJsonValue[],
    agentId: string
): readonly ApiJsonValue[] {
    return rows.filter((row) => {
        const record = decodeRecord(row);
        const value = decodeRecord(record.value);
        return record.agentId === agentId && typeof value.topic === 'string' &&
            ALM_INBOUND_MESSAGE_TOPICS.includes(value.topic) &&
            decodeRecord(decodeRecord(value.payload).data).typeId === PUBLICATION_WORKLOAD_FRAME_TYPE_ID;
    });
}

/** The left names every field of every row it cannot read, each issue starting with `<path>[i]` and the field's path. */
export function decodePublicationWorkloadArrivals(
    rows: readonly ApiJsonValue[],
    path: string
): Either<readonly string[], readonly PublicationWorkloadArrival[]> {
    const arrivals = rows.map((row, index) => decodeArrival(row, `${path}[${index}]`));
    const issues = EitherCollectors.toListFoldLefts(arrivals).flat();
    return issues.length > 0 ? Either.ofLeft(issues) : Either.ofRight(EitherCollectors.toListFoldRights(arrivals));
}

/**
 * The row's own clock is the page runtime's when its log recorded the event. A copy is timed at its send by its
 * publisher's loop, so the payload's stamp is not read here.
 */
function decodeArrival(row: ApiJsonValue, path: string): Either<readonly string[], PublicationWorkloadArrival> {
    const record = decodeRecord(row);
    const payload = decodeRecord(decodeRecord(record.value).payload);
    const atEpochMs = decodeFiniteNumber(record.atEpochMs);
    const senderId = decodeNonBlankText(payload.senderId);
    const seq = decodePositiveInteger(decodeRecord(decodeRecord(payload.data).payload).seq);
    if (atEpochMs === undefined || senderId === undefined || seq === undefined) {
        return Either.ofLeft([
            ...(atEpochMs === undefined ? [`${path}.atEpochMs must be a finite number`] : []),
            ...(senderId === undefined ? [`${path}.value.payload.senderId must name the sending session`] : []),
            ...(seq === undefined
                ? [`${path}.value.payload.data.payload.seq must be a whole number of at least 1`]
                : [])
        ]);
    }
    return Either.ofRight({ senderId, seq, atEpochMs });
}
