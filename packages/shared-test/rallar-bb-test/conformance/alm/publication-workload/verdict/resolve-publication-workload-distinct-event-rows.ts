import type { ApiJsonValue } from '@shared/api/api-json-value.ts';

import {
    decodeFiniteNumber,
    decodeNonBlankText,
    decodeNonNegativeInteger,
    decodePositiveInteger,
    decodeRecord
} from '../../../../runtime/decode-runtime-result-values.ts';

/** The place of a row in its page's log: the event's number in one runtime's one generation. */
export interface PublicationWorkloadEventPlace {
    readonly agentId: string;
    readonly runtimeId: string;
    readonly generation: number;
    readonly ordinal: number;
}

/** `undefined` for a row no page numbered, as one the control server wrote itself. */
export function decodePublicationWorkloadEventPlace(row: ApiJsonValue): PublicationWorkloadEventPlace | undefined {
    const record = decodeRecord(row);
    const history = decodeRecord(decodeRecord(record.value).history);
    const agentId = decodeNonBlankText(record.agentId);
    const runtimeId = decodeNonBlankText(history.runtimeId);
    const generation = decodeNonNegativeInteger(history.generation);
    const ordinal = decodePositiveInteger(history.ordinal);
    return agentId === undefined || runtimeId === undefined || generation === undefined || ordinal === undefined
        ? undefined
        : { agentId, runtimeId, generation, ordinal };
}

export interface PublicationWorkloadDistinctEventRows {
    /** Each event once, in the first version recorded: a row recorded again is no second copy of a frame. */
    readonly eventRows: readonly ApiJsonValue[];
    /** Each event the journal holds in two versions: which of them the page logged is not on record. */
    readonly issues: readonly string[];
}

export function resolvePublicationWorkloadDistinctEventRows(
    eventRows: readonly ApiJsonValue[]
): PublicationWorkloadDistinctEventRows {
    const placed = new Map<string, ApiJsonValue>();
    const distinct: ApiJsonValue[] = [];
    const issues = new Set<string>();
    for (const row of eventRows) {
        const place = decodePublicationWorkloadEventPlace(row);
        const key = place === undefined
            ? undefined
            : JSON.stringify([place.agentId, place.runtimeId, place.generation, place.ordinal]);
        const first = key === undefined ? undefined : placed.get(key);
        if (first === undefined) {
            distinct.push(row);
            if (key !== undefined) {
                placed.set(key, row);
            }
        }
        else if (JSON.stringify(first) !== JSON.stringify(row)) {
            issues.add(`events.jsonl holds different rows of event ${place?.ordinal} of the page of ${place?.agentId}`);
        }
    }
    return { eventRows: distinct, issues: [...issues] };
}

/**
 * The rows with each page's in the order it logged them: by their number within one generation of one runtime, whatever
 * the page's clock did meanwhile, and by time alone from one generation to another. A row no page numbered stands alone.
 */
export function toPublicationWorkloadPageOrder(eventRows: readonly ApiJsonValue[]): readonly ApiJsonValue[] {
    const placed = eventRows.map((row, index) => {
        const place = decodePublicationWorkloadEventPlace(row);
        return {
            row,
            ordinal: place?.ordinal ?? 0,
            generationKey: place === undefined
                ? String(index)
                : JSON.stringify([place.agentId, place.runtimeId, place.generation]),
            atEpochMs: decodeFiniteNumber(decodeRecord(row).atEpochMs) ?? 0
        };
    });
    return [...Map.groupBy(placed, ({ generationKey }) => generationKey).values()]
        .map((rows) => rows.toSorted((left, right) => left.ordinal - right.ordinal))
        .toSorted(([left], [right]) => left.atEpochMs - right.atEpochMs)
        .flatMap((rows) => rows.map(({ row }) => row));
}
