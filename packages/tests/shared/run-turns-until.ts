/**
 * Yields one microtask turn at a time until `reached`: no timer runs meanwhile. It gives up after 1,000 turns, which a
 * path that waits for a timer never gets past. How many turns a path takes is not a property of it (the same path
 * takes a different number from one message to the next), so the count is not returned.
 */
export async function runTurnsUntil(reached: () => boolean): Promise<void> {
    for (let turns = 0; !reached() && turns < 1_000; turns += 1) {
        await Promise.resolve();
    }
}
