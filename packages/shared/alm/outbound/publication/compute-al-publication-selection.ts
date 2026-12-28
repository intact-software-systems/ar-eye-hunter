import type { ALPublicationDrainBudget } from '../../../al-contracts/publication/al-publication-policy.ts';

export interface ALPublicationSelectionCandidate {
    readonly bytes: number;
    readonly expiresAtMs: number;
}

export interface ComputeALPublicationSelectionInput<T extends ALPublicationSelectionCandidate> {
    /** The lane's streams in the order of their turns, each oldest first; one that holds nothing is passed over. */
    readonly streams: readonly (readonly T[])[];
    readonly drain: ALPublicationDrainBudget;
    readonly nowMs: number;
}

export interface ALPublicationSelection<T extends ALPublicationSelectionCandidate> {
    readonly selected: readonly T[];
    readonly expired: readonly T[];
    /** Aligned with the input streams by index: what each still holds for a later opportunity. */
    readonly remaining: readonly (readonly T[])[];
}

/**
 * Expired values leave first and spend no budget; the rest are taken stream by stream in turn, each stream oldest
 * first, until the next value would pass the message or byte budget, and everything after it waits (D469, D478).
 */
export function computeALPublicationSelection<T extends ALPublicationSelectionCandidate>(
    input: ComputeALPublicationSelectionInput<T>
): ALPublicationSelection<T> {
    const live = input.streams.map((stream) => stream.filter((value) => input.nowMs < value.expiresAtMs));
    const selected = computeFittingValues(live.flat(), input.drain);
    const taken = new Set(selected);
    return {
        selected,
        expired: input.streams.flat().filter((value) => input.nowMs >= value.expiresAtMs),
        remaining: live.map((stream) => stream.filter((value) => !taken.has(value)))
    };
}

function computeFittingValues<T extends ALPublicationSelectionCandidate>(
    ordered: readonly T[],
    drain: ALPublicationDrainBudget
): readonly T[] {
    let bytes = 0;
    for (const [index, value] of ordered.entries()) {
        bytes += value.bytes;
        if (index >= drain.messages || bytes > drain.bytes) {
            return ordered.slice(0, index);
        }
    }
    return ordered;
}
