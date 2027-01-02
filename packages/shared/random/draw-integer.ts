/** The generators of `random` draw 32 bits. */
const RANDOM_RANGE = 2 ** 32;

/**
 * An integer from 0 up to but not including `bound`, each as likely as the others. It draws again when a draw is one of
 * the last few that do not divide evenly by `bound`.
 */
export function drawInteger(bound: number, random: () => number): number {
    const evenRange = RANDOM_RANGE - RANDOM_RANGE % bound;
    let drawn = Math.floor(random() * RANDOM_RANGE);
    while (drawn >= evenRange) {
        drawn = Math.floor(random() * RANDOM_RANGE);
    }
    return drawn % bound;
}
