import type { RallarCrdtDurableUpdateRecord } from './crdt-durable-log.ts';
import type { RallarCrdtOperationBatch } from './crdt-types.ts';

export function findAppendSequenceGaps<TPayload extends RallarCrdtOperationBatch>(
    records: readonly RallarCrdtDurableUpdateRecord<TPayload>[]
): readonly number[] {
    const sorted = [...records]
        .map((record) => record.append.appendSequence)
        .sort((left, right) => left - right);
    const gaps: number[] = [];

    for (let index = 1; index < sorted.length; index += 1) {
        const previous = sorted[index - 1] ?? 0;
        const current = sorted[index] ?? previous;
        for (let missing = previous + 1; missing < current; missing += 1) {
            gaps.push(missing);
        }
    }

    return gaps;
}
