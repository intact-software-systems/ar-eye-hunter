import type { ApiJsonValue } from '@shared/api/api-json-value.ts';
import { Either, EitherCollectors } from '@shared/resilience/Either.ts';

import type { RallarBlackBoxTestRecord } from '../../../../rallar-black-box-test-contracts.ts';
import {
    decodeFiniteNumber,
    decodeNonNegativeInteger,
    decodeRecord
} from '../../../../runtime/decode-runtime-result-values.ts';

import { ALM_OUTBOUND_DIAGNOSTICS_TOPIC } from '../../alm-conformance-diagnostic-waits.ts';

/** Whose rows of the recorder's `events.jsonl` to read, and of which of its page's lanes. */
export interface PublicationWorkloadLaneRowsInput {
    readonly agentId: string;
    /** The lane as the page's diagnostics name it: `topicId/typeId`. */
    readonly laneKey: string;
    readonly eventRows: readonly ApiJsonValue[];
}

/** One lane's staging and opportunity diagnostics on one page, each list in time order. */
export interface PublicationWorkloadLaneEvents {
    /** The times the stage took a value: a `publication-staging` of outcome `staged`. */
    readonly stagedAtMs: readonly number[];
    readonly opportunities: readonly PublicationWorkloadOpportunity[];
}

/**
 * One opportunity that held a value, as its `publication-opportunity` diagnostic states it. The page writes it after the
 * opportunity's submit settles, so its row can follow a later staging's.
 */
export interface PublicationWorkloadOpportunity {
    readonly atMs: number;
    readonly selected: number;
    /** The values still staged after it, waiting for the lane's next opportunity. */
    readonly deferred: number;
    readonly expired: number;
    /** The envelope bytes of the selected values. */
    readonly bytes: number;
}

/** A row decoded as one of the two events, or as no event of the lane. */
type LaneRow =
    | Readonly<{ kind: 'staged'; atMs: number; }>
    | Readonly<{ kind: 'opportunity'; opportunity: PublicationWorkloadOpportunity; }>
    | Readonly<{ kind: 'other'; }>;

/**
 * Rows of other agents, of other topics, of other lanes and of other events are left out, not refused. The left names
 * every field of a row of the lane's two events it cannot read, under `<path>[i].value.payload.data`. Both lists are
 * put in time order: the rows are in the order the page wrote them, not the order the stage ran.
 */
export function decodePublicationWorkloadLaneEvents(
    input: PublicationWorkloadLaneRowsInput,
    path: string
): Either<readonly string[], PublicationWorkloadLaneEvents> {
    const rows = input.eventRows.map((row, index) => decodeLaneRow(row, input, `${path}[${index}].value.payload.data`));
    const issues = EitherCollectors.toListFoldLefts(rows).flat();
    if (issues.length > 0) {
        return Either.ofLeft(issues);
    }
    const decoded = EitherCollectors.toListFoldRights(rows);
    return Either.ofRight({
        stagedAtMs: decoded.flatMap((row) => row.kind === 'staged' ? [row.atMs] : []).sort((a, b) => a - b),
        opportunities: decoded.flatMap((row) => row.kind === 'opportunity' ? [row.opportunity] : [])
            .sort((a, b) => a.atMs - b.atMs)
    });
}

function decodeLaneRow(
    row: ApiJsonValue,
    input: PublicationWorkloadLaneRowsInput,
    path: string
): Either<readonly string[], LaneRow> {
    const record = decodeRecord(row);
    const value = decodeRecord(record.value);
    const data = decodeRecord(decodeRecord(value.payload).data);
    if (
        record.agentId !== input.agentId || value.topic !== ALM_OUTBOUND_DIAGNOSTICS_TOPIC ||
        data.laneKey !== input.laneKey
    ) {
        return Either.ofRight({ kind: 'other' });
    }
    if (data.kind === 'publication-staging' && data.outcome === 'staged') {
        const atMs = decodeFiniteNumber(data.atMs);
        return atMs === undefined
            ? Either.ofLeft([`${path}.atMs must be a finite number`])
            : Either.ofRight({ kind: 'staged', atMs });
    }
    return data.kind === 'publication-opportunity' ? decodeOpportunity(data, path) : Either.ofRight({ kind: 'other' });
}

/** Every field of an opportunity's diagnostic is named in the left where it cannot be read. */
function decodeOpportunity(data: RallarBlackBoxTestRecord, path: string): Either<readonly string[], LaneRow> {
    const atMs = decodeFiniteNumber(data.atMs);
    const selected = decodeNonNegativeInteger(data.selected);
    const deferred = decodeNonNegativeInteger(data.deferred);
    const expired = decodeNonNegativeInteger(data.expired);
    const bytes = decodeNonNegativeInteger(data.bytes);
    const counts = { selected, deferred, expired, bytes };
    if (
        atMs === undefined || selected === undefined || deferred === undefined || expired === undefined ||
        bytes === undefined
    ) {
        return Either.ofLeft([
            ...(atMs === undefined ? [`${path}.atMs must be a finite number`] : []),
            ...Object.entries(counts).flatMap(([field, count]) =>
                count === undefined ? [`${path}.${field} must be a whole number of at least 0`] : []
            )
        ]);
    }
    return Either.ofRight({ kind: 'opportunity', opportunity: { atMs, selected, deferred, expired, bytes } });
}
