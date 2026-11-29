import type { ApiJsonValue } from '@shared/api/api-json-value.ts';
import { Either, EitherCollectors } from '@shared/resilience/Either.ts';

import {
    decodeFiniteNumber,
    decodeNonBlankText,
    decodePositiveInteger,
    decodeRecord
} from '../../../runtime/decode-runtime-result-values.ts';

import type { PublicationWorkloadArrival } from './compute-publication-workload-churn-figures.ts';
import {
    PUBLICATION_WORKLOAD_FRAME_TYPE_ID,
    PUBLICATION_WORKLOAD_SENT_AT_FIELD
} from './to-publication-workload-payload.ts';

/** The topics of a page's inbound log a count reads, one for each carrier that brought the copy. */
const INBOUND_MESSAGE_TOPICS: readonly string[] = ['rallar.browser.ws.message', 'rallar.browser.messages.rtc.message'];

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
            INBOUND_MESSAGE_TOPICS.includes(value.topic) &&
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

/** The row's own clock is the page runtime's when its log recorded the event; the stamp is the payload's. */
function decodeArrival(row: ApiJsonValue, path: string): Either<readonly string[], PublicationWorkloadArrival> {
    const record = decodeRecord(row);
    const payload = decodeRecord(decodeRecord(record.value).payload);
    const framePayload = decodeRecord(decodeRecord(payload.data).payload);
    const atEpochMs = decodeFiniteNumber(record.atEpochMs);
    const senderId = decodeNonBlankText(payload.senderId);
    const seq = decodePositiveInteger(framePayload.seq);
    const sentAtEpochMs = decodeFiniteNumber(framePayload[PUBLICATION_WORKLOAD_SENT_AT_FIELD]);
    if (atEpochMs === undefined || senderId === undefined || seq === undefined || sentAtEpochMs === undefined) {
        const framePath = `${path}.value.payload.data.payload`;
        return Either.ofLeft([
            ...(atEpochMs === undefined ? [`${path}.atEpochMs must be a finite number`] : []),
            ...(senderId === undefined ? [`${path}.value.payload.senderId must name the sending session`] : []),
            ...(seq === undefined ? [`${framePath}.seq must be a whole number of at least 1`] : []),
            ...(sentAtEpochMs === undefined
                ? [`${framePath}.${PUBLICATION_WORKLOAD_SENT_AT_FIELD} must be a finite number`]
                : [])
        ]);
    }
    return Either.ofRight({ senderId, seq, sentAtEpochMs, atEpochMs });
}
