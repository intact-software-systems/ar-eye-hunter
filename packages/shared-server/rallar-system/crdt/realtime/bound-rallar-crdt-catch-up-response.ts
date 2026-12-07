import { toRallarCrdtAppendCursor, type RallarCrdtCatchUpResponseEnvelope } from '@shared/crdt/mod.ts';

export function boundRallarCrdtCatchUpResponse(response: RallarCrdtCatchUpResponseEnvelope, limit: number): RallarCrdtCatchUpResponseEnvelope | null {
    const encoder = new TextEncoder();
    if (encoder.encode(JSON.stringify(response)).length <= limit) return response;
    const page = response.page;
    let bounded: RallarCrdtCatchUpResponseEnvelope | null = null;
    // Resume from the last delivered append without dropping the requested snapshot.
    let low = 0;
    let high = page.records.length;
    while (low < high) {
        const count = Math.ceil((low + high) / 2);
        const records = page.records.slice(0, count);
        const lastSequence = records[count - 1].append.appendSequence;
        const candidate = { ...response, page: { ...page, records, lastSequence,
            nextCursor: toRallarCrdtAppendCursor(lastSequence), hasMore: count < page.records.length || page.hasMore } };
        if (encoder.encode(JSON.stringify(candidate)).length <= limit) {
            low = count;
            bounded = candidate;
        } else {
            high = count - 1;
        }
    }
    return bounded;
}
