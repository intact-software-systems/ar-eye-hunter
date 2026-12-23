/**
 * Yields one microtask turn at a time until `reached`, and returns how many it yielded: no timer runs meanwhile. It
 * gives up after 1,000 turns, which a path that waits for a timer never gets past.
 */
export async function runTurnsUntil(reached: () => boolean): Promise<number> {
    let turns = 0;
    while (!reached() && turns < 1_000) {
        await Promise.resolve();
        turns += 1;
    }
    return turns;
}
