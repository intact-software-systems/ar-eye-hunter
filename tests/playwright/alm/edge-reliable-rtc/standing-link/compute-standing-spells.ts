export interface UnsentSample {
    readonly atMs: number;
    readonly unsentBytes: number;
    /** Handed to the channel so far and no longer unsent. */
    readonly leftBytes: number;
}

export interface StandingSpell {
    readonly startMs: number;
    readonly endMs: number;
}

/** A spell shorter than this is no standing link: the longest stall of the poor network lasts 5 s, a usual one 3. */
export const STANDING_MS = 3_000;

/** The spells in which something was unsent all the time and not one byte left. */
export function computeStandingSpells(samples: readonly UnsentSample[]): readonly StandingSpell[] {
    const spells: StandingSpell[] = [];
    let start = samples[0];
    for (const [index, sample] of samples.entries()) {
        const next = samples[index + 1];
        if (next === undefined || next.leftBytes !== start!.leftBytes || next.unsentBytes === 0) {
            if (start!.unsentBytes > 0 && sample.atMs - start!.atMs > STANDING_MS) {
                spells.push({ startMs: start!.atMs, endMs: sample.atMs });
            }
            start = next;
        }
    }
    return spells;
}

export interface LinkTruth {
    /** The share of the samples in which more had arrived at the other page than this one was told had left. */
    readonly impossibleShare: number;
    /** By how many bytes at most. */
    readonly mostImpossibleBytes: number;
    /** The longest time in which nothing arrived although something was on its way. */
    readonly longestSilenceMs: number;
    /** The share of the time in such silences of more than `STANDING_MS`. */
    readonly silentShare: number;
}

export const LINK_MESSAGE_BYTES = 1_400;

/** What the receiving page saw beside what the sending one was told: both clocks are this machine's. */
export function computeLinkTruth(
    samples: readonly UnsentSample[],
    arrivals: readonly { readonly atMs: number; }[]
): LinkTruth {
    const ahead: number[] = [];
    let arrived = 0;
    for (const { atMs, leftBytes } of samples) {
        while (arrived < arrivals.length && arrivals[arrived]!.atMs <= atMs) {
            arrived += 1;
        }
        ahead.push(arrived * LINK_MESSAGE_BYTES - leftBytes);
    }
    const [startMs, endMs] = [samples[0]!.atMs, samples.at(-1)!.atMs];
    const marks = [
        startMs,
        ...arrivals.map(({ atMs }) => atMs).filter((atMs) => atMs > startMs && atMs < endMs),
        endMs
    ];
    const silences = marks.slice(1).map((atMs, index) => atMs - marks[index]!);
    return {
        impossibleShare: ahead.filter((bytes) => bytes > 0).length / samples.length,
        mostImpossibleBytes: Math.max(0, ...ahead),
        longestSilenceMs: Math.max(...silences),
        silentShare: silences.filter((ms) => ms > STANDING_MS).reduce((sum, ms) => sum + ms, 0) / (endMs - startMs)
    };
}
