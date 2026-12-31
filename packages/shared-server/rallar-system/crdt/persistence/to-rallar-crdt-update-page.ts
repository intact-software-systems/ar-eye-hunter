import { toRallarCrdtAppendCursor, type RallarCrdtUpdatePage } from '@shared/crdt/mod.ts';

/** The page of these records, in append order, with the positions they give it. */
export function toRallarCrdtUpdatePage<TPayload>(
    { document, records, hasMore }: Pick<RallarCrdtUpdatePage<TPayload>, 'document' | 'records' | 'hasMore'>
): RallarCrdtUpdatePage<TPayload> {
    const lastSequence = records.at(-1)?.append.appendSequence;
    return {
        document,
        records,
        firstSequence: records[0]?.append.appendSequence,
        lastSequence,
        nextCursor: lastSequence !== undefined ? toRallarCrdtAppendCursor(lastSequence) : undefined,
        hasMore
    };
}
