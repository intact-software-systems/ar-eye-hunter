import type { ALOrderingObserver } from './resolve-al-ordering-observer-role.ts';

/** A track's buffered copies, as a release reads them after its position moved to `lastContiguousSeq`. */
export interface ResolveALOrderingReleasableSeqInput {
    readonly observer: ALOrderingObserver;
    /** The sequences still buffered, expired ones included. */
    readonly buffered: ReadonlySet<number>;
    readonly lastContiguousSeq: number;
    /** Each live buffered copy's own prior for this receiver, by its sequence; a copy without a record has none. */
    readonly bufferedPriorSeqs: Readonly<Record<number, number>>;
    /** The buffered sequences whose copies are still live. */
    readonly liveBufferedSeqs: readonly number[];
}

/**
 * The buffered copy that follows `lastContiguousSeq`: its next sequence, or a copy whose own prior it is. At the WS
 * server a copy's prior is the WS send it follows, so only the lowest live copy above the position is released, once
 * the position reaches that send: the sequences between went over RTC, and a live copy is never passed.
 */
export function resolveALOrderingReleasableSeq(input: ResolveALOrderingReleasableSeqInput): number | undefined {
    const { buffered, lastContiguousSeq, bufferedPriorSeqs } = input;
    if (lastContiguousSeq < Number.MAX_SAFE_INTEGER && buffered.has(lastContiguousSeq + 1)) {
        return lastContiguousSeq + 1;
    }
    if (input.observer === 'every-track') {
        const lowest = Math.min(
            ...input.liveBufferedSeqs.filter((seq) => seq > lastContiguousSeq && buffered.has(seq))
        );
        const priorSeq = bufferedPriorSeqs[lowest];
        return priorSeq !== undefined && priorSeq <= lastContiguousSeq ? lowest : undefined;
    }
    let releasable: number | undefined;
    for (const seq of buffered) {
        if (bufferedPriorSeqs[seq] === lastContiguousSeq && (releasable === undefined || seq < releasable)) {
            releasable = seq;
        }
    }
    return releasable;
}
